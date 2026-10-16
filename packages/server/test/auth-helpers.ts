import { auth } from '../src/auth/index.ts'
import { hasAccount, prepareSetup, SETUP_CODE_HEADER } from '../src/auth/setup.ts'

export const TEST_ACCOUNT = { name: 'Test', email: 'test@sonar.local', password: 'test-password-123' }

/** Cookie header of a signed-in session, creating the single account on first use. */
export async function sessionCookie(): Promise<string> {
  if (!(await hasAccount())) {
    const code = await prepareSetup()
    await auth.api.signUpEmail({ body: TEST_ACCOUNT, headers: new Headers({ [SETUP_CODE_HEADER]: code! }) })
  }
  const res = await auth.api.signInEmail({ body: { email: TEST_ACCOUNT.email, password: TEST_ACCOUNT.password }, asResponse: true })
  return res.headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')
}
