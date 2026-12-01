// @ts-nocheck — Cette fonction tourne dans Deno (Supabase Edge), pas dans le bundle Vite/TS
//
// Firovia — Edge Function : webhook Stripe (sync subscriptions)
//
// Reçoit les events Stripe et met à jour la table subscriptions :
//   • customer.subscription.created  → trial → active (ou trialing si trial CB)
//   • customer.subscription.updated  → changement plan / période / statut
//   • customer.subscription.deleted  → annulation effective
//   • invoice.payment_failed         → status = 'past_due'
//
// Setup (UNE fois) :
//   1. Dans Stripe Dashboard → Developers → Webhooks → Add endpoint
//   2. URL : https://<project-ref>.supabase.co/functions/v1/stripe-webhook
//   3. Events à écouter : les 4 ci-dessus
//   4. Copier le "Signing secret" (whsec_...)
//   5. supabase secrets set STRIPE_WEBHOOK_SECRET=whsec_xxx
//   6. supabase functions deploy stripe-webhook --no-verify-jwt
//
//   (--no-verify-jwt obligatoire : Stripe n'a pas de JWT Supabase, on
//    vérifie l'authenticité via la signature Stripe-Signature)

import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.4'
import Stripe from 'https://esm.sh/stripe@17.5.0?target=deno'

type PlanInfo = { plan: 'essentiel' | 'starter' | 'pro' | 'enterprise'; billing_period: 'monthly' | 'yearly' }

// Prix par technicien (grille du 13/10/2026). Identifiants publics, écrits en
// dur pour ne dépendre d'aucun secret : un prix absent de la table serait
// classé « enterprise » par resolvePlan.
const SEAT_PRICES: Record<string, PlanInfo> = {
  price_1UQ13C2KbFmYQD88IgXAJzkb: { plan: 'essentiel', billing_period: 'monthly' },
  price_1UQ15a2KbFmYQD88Yv284sG1: { plan: 'essentiel', billing_period: 'yearly' },
  price_1UQ18Y2KbFmYQD88467baI77: { plan: 'pro', billing_period: 'monthly' },
  price_1UQ19a2KbFmYQD88wfLBT8Ap: { plan: 'pro', billing_period: 'yearly' },
}

function buildPriceMap(): Record<string, PlanInfo> {
  const map: Record<string, PlanInfo> = { ...SEAT_PRICES }
  // Anciennes formules forfaitaires (avant le 13/10/2026)
  const starterMonthly = Deno.env.get('STRIPE_PRICE_STARTER_MONTHLY')
  const starterYearly  = Deno.env.get('STRIPE_PRICE_STARTER_YEARLY')
  const proMonthly     = Deno.env.get('STRIPE_PRICE_PRO_MONTHLY')
  const proYearly      = Deno.env.get('STRIPE_PRICE_PRO_YEARLY')
  if (starterMonthly) map[starterMonthly] = { plan: 'starter', billing_period: 'monthly' }
  if (starterYearly)  map[starterYearly]  = { plan: 'starter', billing_period: 'yearly'  }
  if (proMonthly)     map[proMonthly]     = { plan: 'pro',     billing_period: 'monthly' }
  if (proYearly)      map[proYearly]      = { plan: 'pro',     billing_period: 'yearly'  }
  const entMonthly     = Deno.env.get('STRIPE_PRICE_ENTERPRISE_MONTHLY')
  const entYearly      = Deno.env.get('STRIPE_PRICE_ENTERPRISE_YEARLY')
  if (entMonthly)     map[entMonthly]     = { plan: 'enterprise', billing_period: 'monthly' }
  if (entYearly)      map[entYearly]      = { plan: 'enterprise', billing_period: 'yearly'  }
  return map
}

/**
 * Prix inconnu = abonnement Entreprise sur mesure créé à la main dans Stripe
 * (devis négocié). La périodicité est déduite de l'intervalle du prix.
 */
function resolvePlan(price: Stripe.Price | null | undefined, map: Record<string, PlanInfo>): PlanInfo | null {
  if (!price?.id) return null
  if (map[price.id]) return map[price.id]
  if (!price.recurring) return null
  return {
    plan: 'enterprise',
    billing_period: price.recurring.interval === 'year' ? 'yearly' : 'monthly',
  }
}

async function resolveOrgFromCustomer(supabase, customerId: string): Promise<string | null> {
  const { data } = await supabase
    .from('subscriptions')
    .select('organization_id')
    .eq('stripe_customer_id', customerId)
    .single()
  return data?.organization_id ?? null
}

function toIso(unixSeconds: number | null | undefined): string | null {
  if (!unixSeconds) return null
  return new Date(unixSeconds * 1000).toISOString()
}

/**
 * Fire-and-forget : envoie une notif email interne à contact@firovia.fr
 * sur les événements de cycle de vie subscription. N'attend pas la réponse
 * pour ne pas bloquer le webhook (Stripe attend un 200 rapide).
 */
function notifyLifecycle(kind: string, organizationId: string): void {
  const url = `${Deno.env.get('SUPABASE_URL')}/functions/v1/notify-lifecycle`
  fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')}`,
    },
    body: JSON.stringify({ kind, organization_id: organizationId }),
  }).catch((e) => console.warn('[stripe-webhook] notify-lifecycle failed', e))
}

serve(async (req) => {
  const STRIPE_SECRET_KEY = Deno.env.get('STRIPE_SECRET_KEY')
  const STRIPE_WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET')

  if (!STRIPE_SECRET_KEY || !STRIPE_WEBHOOK_SECRET) {
    return new Response('Stripe not configured', { status: 503 })
  }

  const stripe = new Stripe(STRIPE_SECRET_KEY, { apiVersion: '2024-11-20.acacia' })

  // ─── Vérification signature Stripe ────────────────────────
  const signature = req.headers.get('stripe-signature')
  if (!signature) return new Response('Missing stripe-signature', { status: 400 })

  const rawBody = await req.text()
  let event: Stripe.Event
  try {
    event = await stripe.webhooks.constructEventAsync(
      rawBody,
      signature,
      STRIPE_WEBHOOK_SECRET,
    )
  } catch (e) {
    console.error('[stripe-webhook] signature invalide', e)
    return new Response(
      `Webhook signature verification failed: ${e instanceof Error ? e.message : 'unknown'}`,
      { status: 400 },
    )
  }

  // Client service_role (bypass RLS) — seule façon d'écrire dans subscriptions
  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  )

  const priceMap = buildPriceMap()

  try {
    switch (event.type) {
      case 'customer.subscription.created':
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription
        const item = subscription.items.data[0] ?? null
        const price = item?.price ?? null
        const priceId = price?.id ?? null
        const planInfo = resolvePlan(price, priceMap)

        const orgId =
          (subscription.metadata?.organization_id as string | undefined) ??
          (await resolveOrgFromCustomer(supabase, subscription.customer as string))

        if (!orgId) {
          console.warn('[stripe-webhook] no organization_id for', subscription.id)
          break
        }

        // Abonnement jamais payé (premier paiement refusé ou abandonné, puis
        // expiré au bout de 23 h) : on garde seulement le client Stripe. On ne
        // touche ni à l'essai ni au statut, sinon un essai encore en cours
        // serait coupé par une simple tentative de paiement ratée.
        if (subscription.status === 'incomplete' || subscription.status === 'incomplete_expired') {
          await supabase
            .from('subscriptions')
            .update({ stripe_customer_id: subscription.customer as string })
            .eq('organization_id', orgId)
          console.log('[stripe-webhook] abonnement inachevé ignoré', subscription.id, subscription.status)
          break
        }

        // Récupère l'état AVANT update pour détecter la transition trial → active
        const { data: prevSub } = await supabase
          .from('subscriptions')
          .select('status')
          .eq('organization_id', orgId)
          .single()
        const prevStatus = prevSub?.status ?? null

        await supabase
          .from('subscriptions')
          .update({
            stripe_customer_id:     subscription.customer as string,
            stripe_subscription_id: subscription.id,
            stripe_price_id:        priceId,
            plan:                   planInfo?.plan ?? null,
            billing_period:         planInfo?.billing_period ?? null,
            seat_based:             price?.billing_scheme === 'tiered',
            seats:                  item?.quantity ?? null,
            status:                 subscription.status,
            // Selon la version d'API du point de terminaison, la fin de période
            // est sur l'abonnement (anciennes versions) ou sur sa ligne
            current_period_end:     toIso(subscription.current_period_end ?? item?.current_period_end),
            cancel_at_period_end:   subscription.cancel_at_period_end ?? false,
            trial_ends_at:          toIso(subscription.trial_end),
          })
          .eq('organization_id', orgId)

        // Notif "nouveau client payant" si on passe à 'active' depuis un
        // autre état (évite les doublons de notif à chaque webhook Stripe).
        if (subscription.status === 'active' && prevStatus !== 'active') {
          notifyLifecycle('subscription_activated', orgId)
        }
        break
      }

      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription
        const orgId =
          (subscription.metadata?.organization_id as string | undefined) ??
          (await resolveOrgFromCustomer(supabase, subscription.customer as string))
        if (orgId) {
          // Seulement l'abonnement en cours de l'organisation : la suppression
          // d'un abonnement inachevé (jamais payé) ne doit pas bloquer le compte
          const { data: updated } = await supabase
            .from('subscriptions')
            .update({ status: 'canceled' })
            .eq('organization_id', orgId)
            .eq('stripe_subscription_id', subscription.id)
            .select('organization_id')
          if (updated && updated.length > 0) notifyLifecycle('subscription_canceled', orgId)
        }
        break
      }

      case 'invoice.payment_failed': {
        const invoice = event.data.object as Stripe.Invoice
        const customerId = invoice.customer as string | null
        // Premier paiement refusé sur la page Stripe : le client peut encore
        // réessayer, ce n'est pas un impayé (pas de statut ni d'alerte)
        if (invoice.billing_reason === 'subscription_create') {
          console.log('[stripe-webhook] premier paiement refusé, client toujours sur la page de paiement', invoice.id)
          break
        }
        if (customerId) {
          await supabase
            .from('subscriptions')
            .update({ status: 'past_due' })
            .eq('stripe_customer_id', customerId)
          const orgId = await resolveOrgFromCustomer(supabase, customerId)
          if (orgId) notifyLifecycle('payment_failed', orgId)
        }
        break
      }

      default:
        // Event ignoré — pas d'erreur, Stripe attend juste un 200.
        break
    }
  } catch (e) {
    console.error('[stripe-webhook] handler error', event.type, e)
    return new Response('Handler error', { status: 500 })
  }

  return new Response(JSON.stringify({ received: true, type: event.type }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  })
})
