-- Add specialization column to organization_members
-- Stores medical specialty for doctors (e.g. 'Cardiology', 'Neurology')
-- Used by findAvailableSpecialist voice tool and doctor roster views

ALTER TABLE organization_members
  ADD COLUMN IF NOT EXISTS specialization TEXT;
