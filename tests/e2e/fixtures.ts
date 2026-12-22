// Throwaway local test accounts (local dev database only, never production).
export const TEST_PASSWORD = 'ordlek-local-test-1';
export const testUser = (name: string) => ({ username: name, email: `${name}@example.test`, password: TEST_PASSWORD });
/** An address from the documentation range 203.0.113.0/24 and its neighbours: the sign-up limit is per address. */
export const address = () => `203.0.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
