-- Update wage_tax table to include manager and employee tax columns
ALTER TABLE wage_tax ADD COLUMN IF NOT EXISTS manager_tax numeric DEFAULT 0;
ALTER TABLE wage_tax ADD COLUMN IF NOT EXISTS employee_tax numeric DEFAULT 0;

-- Optional: Create indices for the new columns if performance is needed for queries
CREATE INDEX IF NOT EXISTS wage_tax_manager_idx ON wage_tax (manager_tax);
CREATE INDEX IF NOT EXISTS wage_tax_employee_idx ON wage_tax (employee_tax);
