import { NextResponse } from 'next/server';

export async function GET() {
  return NextResponse.json({
    service: 'ChatKing Next.js Real-Time Relay',
    status: 'ok',
    timestamp: Date.now(),
  });
}
