import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'

interface BedRecord {
  id: string
  bedNumber: string
  ward: string
  status: string
  stockUnits?: number
  minThreshold?: number
  [key: string]: unknown
}

export async function listBeds(): Promise<unknown[]> {
  return repository.listBeds()
}

export async function updateBed(
  id: string,
  updates: Record<string, unknown>,
  actorId = 'system'
): Promise<unknown> {
  const beds = (await repository.listBeds()) as BedRecord[]
  const index = beds.findIndex((b) => b.id === id)
  if (index === -1) {
    throw new AppError(404, 'Bed not found')
  }
  beds[index] = { ...beds[index], ...updates }
  await auditService.log({
    actorId,
    actionType: 'bed_updated',
    entityType: 'bed',
    entityId: id,
    description: 'Bed status updated',
  })
  return beds[index]
}

export async function listOtSchedule(): Promise<unknown[]> {
  return repository.listOtSchedule()
}

export async function createOtBooking(payload: Record<string, unknown>, actorId = 'system'): Promise<unknown> {
  const booking = {
    id: `OT-${Date.now()}`,
    ...payload,
    status: 'scheduled',
    createdAt: new Date().toISOString(),
  }
  await auditService.log({
    actorId,
    actionType: 'ot_booking_created',
    entityType: 'ot_schedule',
    entityId: String(booking.id),
    description: 'OT booking created',
  })
  return booking
}

export async function updateOtBooking(
  id: string,
  updates: Record<string, unknown>,
  actorId = 'system'
): Promise<unknown> {
  const schedule = (await repository.listOtSchedule()) as BedRecord[]
  const index = schedule.findIndex((s) => s.id === id)
  if (index === -1) {
    throw new AppError(404, 'OT booking not found')
  }
  schedule[index] = { ...schedule[index], ...updates }
  await auditService.log({
    actorId,
    actionType: 'ot_booking_updated',
    entityType: 'ot_schedule',
    entityId: id,
    description: 'OT booking updated',
  })
  return schedule[index]
}

export async function listPharmacyInventory(): Promise<unknown[]> {
  return repository.listPharmacyInventory()
}

export async function getLowStockItems(): Promise<unknown[]> {
  const inventory = (await repository.listPharmacyInventory()) as BedRecord[]
  return inventory.filter((item) => {
    const stock = Number(item.stockUnits ?? 0)
    const threshold = Number(item.minThreshold ?? 50)
    return stock < threshold
  })
}

export async function updatePharmacyStock(
  id: string,
  updates: Record<string, unknown>,
  actorId = 'system'
): Promise<unknown> {
  const inventory = (await repository.listPharmacyInventory()) as BedRecord[]
  const index = inventory.findIndex((item) => item.id === id)
  if (index === -1) {
    throw new AppError(404, 'Pharmacy item not found')
  }
  inventory[index] = { ...inventory[index], ...updates }
  await auditService.log({
    actorId,
    actionType: 'pharmacy_stock_updated',
    entityType: 'pharmacy_inventory',
    entityId: id,
    description: 'Pharmacy stock updated',
  })
  return inventory[index]
}
