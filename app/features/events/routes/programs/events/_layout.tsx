import { Outlet } from 'react-router'
import { eventGate } from '~/features/events/server/event-gate.server'
import type { Route } from './+types/_layout'

// An event that is not for the reader refuses every address under its own, its resource routes and actions included.
export const middleware: Route.MiddlewareFunction[] = [({ context, params }) => eventGate({ context, params })]

export default function EventLayout() {
  return <Outlet />
}
