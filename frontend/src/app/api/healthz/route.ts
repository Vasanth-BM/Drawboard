import { NextResponse } from 'next/server';

/**
 * Container liveness probe for the Next.js server.
 *
 * Deliberately checks nothing but the process itself. If it also pinged the
 * API, a backend restart would mark the frontend unhealthy and take down a
 * container that is perfectly capable of serving pages — turning one outage
 * into two.
 */
export const dynamic = 'force-dynamic';

export function GET(): NextResponse {
  return NextResponse.json({
    status: 'ok',
    service: 'drawboard-frontend',
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
}
