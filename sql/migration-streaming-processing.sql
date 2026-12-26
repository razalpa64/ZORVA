-- =============================================================================
-- ZORVA streaming/processing migration (run once, after zorva-setup.sql and
-- migration-catalog-overhaul.sql). Idempotent.
--
-- Adds background-processing state to Drive file assets. The admin Drive
-- flow tracks: pending → validating → indexing → generating-thumbnail →
-- ready | failed. The app probes for this column and keeps working
-- without it (status simply isn't persisted until the migration runs).
-- =============================================================================

alter table public.file_assets
  add column if not exists processing_status text not null default 'pending';

do $$
begin
  alter table public.file_assets
    add constraint file_assets_processing_status_check
    check (processing_status in (
      'pending', 'validating', 'indexing', 'processing', 'generating-thumbnail',
      'ready', 'failed', 'skipped'
    ));
exception
  when duplicate_object then null;
end $$;

comment on column public.file_assets.processing_status is
  'Background processing state for the linked Drive file (streaming reader overhaul).';
