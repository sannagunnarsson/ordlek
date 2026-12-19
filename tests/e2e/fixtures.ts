// Throwaway local test accounts (local dev database only, never production).
export const TEST_PASSWORD = 'ordlek-local-test-1';
export const testUser = (name: string) => ({ username: name, email: `${name}@example.test`, password: TEST_PASSWORD });
