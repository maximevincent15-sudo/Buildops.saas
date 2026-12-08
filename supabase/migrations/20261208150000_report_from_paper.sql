-- Rapports repris d'un rapport papier (historique d'un client).
-- La visite a ete faite sur papier : le PDF ne doit pas dire
-- "signe electroniquement". Par defaut false (rapports faits dans l'app).
alter table public.reports
  add column if not exists from_paper boolean not null default false;

comment on column public.reports.from_paper is
  'Rapport repris d''un rapport papier : le PDF indique "rapport etabli sur papier" au lieu de "signe electroniquement".';
