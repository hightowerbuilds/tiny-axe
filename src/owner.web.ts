// The web build (used by the UI tests) has no Face ID, so there is nothing to confirm.
export async function confirmOwner(_reason: string): Promise<boolean> {
  return true;
}
