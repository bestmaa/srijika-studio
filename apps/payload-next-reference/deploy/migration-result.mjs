export function requireMigrationSuccess(output) {
  if (
    output.includes('Error running migration') ||
    !output.split(/\r?\n/u).includes('Srijika migration verified.')
  ) {
    throw new Error(
      'Payload exited without a verified migration. Check migration logs and database readiness.',
    );
  }
}
