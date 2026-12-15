// The part of web-push 4 (ESM, no types of its own) that server.ts uses.
declare module 'web-push' {
  import type { Agent } from 'node:https'
  export interface VapidKeys {
    publicKey: string
    privateKey: string
  }
  export interface PushSubscription {
    endpoint: string
    keys: { p256dh: string; auth: string }
  }
  export interface RequestOptions {
    TTL?: number
    urgency?: 'very-low' | 'low' | 'normal' | 'high'
    topic?: string
    timeout?: number
    agent?: Agent
    headers?: Record<string, string>
  }
  export interface SendResult {
    statusCode: number
    body: string
    headers: Record<string, string>
  }
  export class WebPushError extends Error {
    statusCode: number
    headers: Record<string, string>
    body: string
    endpoint: string
  }
  export function generateVAPIDKeys(): VapidKeys
  export function setVapidDetails(subject: string, publicKey: string, privateKey: string): void
  export function sendNotification(
    subscription: PushSubscription,
    payload?: string | Buffer | null,
    options?: RequestOptions
  ): Promise<SendResult>
}
