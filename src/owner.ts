import * as LocalAuthentication from 'expo-local-authentication';

// Confirms the phone's owner is holding it before an agent may act: Face ID, or the passcode
// when Face ID fails or isn't set up. A phone with no passcode at all has nothing to check.
export async function confirmOwner(reason: string): Promise<boolean> {
  try {
    if (await LocalAuthentication.getEnrolledLevelAsync() === LocalAuthentication.SecurityLevel.NONE) return true;
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: reason, cancelLabel: 'Cancel' });
    return result.success;
  } catch {
    return false;
  }
}
