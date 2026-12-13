// Send signed-out visitors of app screens to the sign-in page. This only checks that a session
// cookie exists; every API route verifies the session itself.
// With LOGIN_REQUIRED=false there is no sign-in: nobody is sent to /login, and the sign-in screens
// lead back to the app.
import { NextResponse, type NextRequest } from 'next/server'

const PUBLIC = ['/login', '/register', '/privacy', '/about', '/offline', '/share']
const AUTH_SCREENS = ['/login', '/register']

/** Same reading of the variable as src/server/config.ts (which the proxy bundle cannot import). */
function loginOff(): boolean {
  const v = process.env.LOGIN_REQUIRED
  return v !== undefined && v !== '' && !['1', 'true', 'yes', 'on'].includes(v.toLowerCase())
}

export function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl
  if (loginOff()) {
    if (AUTH_SCREENS.includes(pathname)) {
      const url = req.nextUrl.clone()
      url.pathname = '/'
      url.search = ''
      return NextResponse.redirect(url)
    }
    return NextResponse.next()
  }
  if (PUBLIC.some((p) => pathname === p || pathname.startsWith(p + '/'))) return NextResponse.next()
  if (req.cookies.has('on_session')) {
    // a brand new account goes to the setup survey before any app screen renders
    if (req.cookies.get('on_setup')?.value === '1' && pathname !== '/welcome') {
      const url = req.nextUrl.clone()
      url.pathname = '/welcome'
      url.search = ''
      return NextResponse.redirect(url)
    }
    return NextResponse.next()
  }
  const url = req.nextUrl.clone()
  url.pathname = '/login'
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`
  return NextResponse.redirect(url)
}

export const config = {
  matcher: ['/((?!api|_next|icons|manifest.webmanifest|sw.js|favicon.ico|robots.txt).*)'],
}
