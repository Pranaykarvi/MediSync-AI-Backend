import { repository } from '../db/repository'
import * as auditService from './auditService'
import { AppError } from '../middleware/errorHandler'
import { requireOrganizationId } from '../lib/requireOrganizationId'

const OT_STATUSES = ['scheduled', 'in_progress', 'completed', 'cancelled', 'postponed'] as const

interface PharmacyItem {
  isLowStock?: boolean
  [key: string]: unknown
}

export async function listBeds(organizationId?: string): Promise<unknown[]> {
  requireOrganizationId(organizationId)
  return repository.listBeds(organizationId)
}

export async function updateBed(
  id: string,
  updates: Record<string, unknown>,
  actorId = 'system',
  organizationId?: string
): Promise<unknown> {
  requireOrganizationId(organizationId)
  const fields: Record<string, unknown> = {}

  if (typeof updates.isOccupied === 'boolean') {
    if (updates.isOccupied) {
      fields.status = 'occupied'
      fields.admittedAt = new Date().toISOString()
    } else {
      fields.status = 'available'
      fields.patientId = null
      fields.patientName = null
      fields.caseId = null
      fields.admittedAt = null
      fields.riskScore = null
    }
  }
  if (typeof updates.patientName === 'string') fields.patientName = updates.patientName
  if (typeof updates.patientId === 'string' || updates.patientId === null) fields.patientId = updates.patientId
  if (typeof updates.caseId === 'string' || updates.caseId === null) fields.caseId = updates.caseId
  if (typeof updates.status === 'string') fields.status = updates.status

  if (Object.keys(fields).length === 0) {
    throw new AppError(400, 'No valid bed fields to update')
  }

  const bed = await repository.updateBed(id, fields, organizationId)
  if (!bed) {
    throw new AppError(404, 'Bed not found')
  }
  await auditService.log({
    actorId,
    actionType: 'bed_updated',
    entityType: 'bed',
    entityId: id,
    description: 'Bed status updated',
    organizationId,
  })
  return bed
}

export async function listOtSchedule(organizationId?: string): Promise<unknown[]> {
  requireOrganizationId(organizationId)
  return repository.listOtSchedule(organizationId)
}

export async function createOtBooking(
  payload: Record<string, unknown>,
  actorId = 'system',
  organizationId?: string
): Promise<unknown> {
  const orgId = requireOrganizationId(organizationId)
  const patientName = typeof payload.patientName === 'string' ? payload.patientName.trim() : ''
  const procedure = typeof payload.procedure === 'string' ? payload.procedure.trim() : ''
  const surgeon = typeof payload.surgeon === 'string' ? payload.surgeon.trim() : ''
  const scheduledAt = typeof payload.scheduledAt === 'string' ? payload.scheduledAt : ''

  if (!patientName || !procedure || !surgeon || !scheduledAt || Number.isNaN(Date.parse(scheduledAt))) {
    throw new AppError(400, 'patientName, procedure, surgeon, and a valid scheduledAt are required')
  }

  const booking = (await repository.createOtBooking({
    patientName,
    procedureName: procedure,
    surgeonName: surgeon,
    scheduledStart: new Date(scheduledAt).toISOString(),
    status: 'scheduled',
    organizationId: orgId,
  })) as { id?: unknown }

  await auditService.log({
    actorId,
    actionType: 'ot_booking_created',
    entityType: 'ot_schedule',
    entityId: String(booking.id ?? ''),
    description: 'OT booking created',
    organizationId: orgId,
  })
  return booking
}

export async function updateOtBooking(
  id: string,
  updates: Record<string, unknown>,
  actorId = 'system',
  organizationId?: string
): Promise<unknown> {
  requireOrganizationId(organizationId)
  const fields: Record<string, unknown> = {}

  if (typeof updates.status === 'string') {
    if (!OT_STATUSES.includes(updates.status as (typeof OT_STATUSES)[number])) {
      throw new AppError(400, `status must be one of: ${OT_STATUSES.join(', ')}`)
    }
    fields.status = updates.status
    if (updates.status === 'in_progress') fields.actualStart = new Date().toISOString()
    if (updates.status === 'completed') fields.actualEnd = new Date().toISOString()
  }
  if (typeof updates.notes === 'string') fields.notes = updates.notes

  if (Object.keys(fields).length === 0) {
    throw new AppError(400, 'No valid OT booking fields to update')
  }

  const booking = await repository.updateOtBooking(id, fields, organizationId)
  if (!booking) {
    throw new AppError(404, 'OT booking not found')
  }
  await auditService.log({
    actorId,
    actionType: 'ot_booking_updated',
    entityType: 'ot_schedule',
    entityId: id,
    description: 'OT booking updated',
    organizationId,
  })
  return booking
}

export async function listPharmacyInventory(organizationId?: string): Promise<unknown[]> {
  requireOrganizationId(organizationId)
  return repository.listPharmacyInventory(organizationId)
}

export async function getLowStockItems(organizationId?: string): Promise<unknown[]> {
  requireOrganizationId(organizationId)
  const inventory = (await repository.listPharmacyInventory(organizationId)) as PharmacyItem[]
  return inventory.filter((item) => item.isLowStock === true)
}

export async function updatePharmacyStock(
  id: string,
  updates: Record<string, unknown>,
  actorId = 'system',
  organizationId?: string
): Promise<unknown> {
  requireOrganizationId(organizationId)
  const stock = Number(updates.stock ?? updates.stockUnits)
  if (!Number.isFinite(stock) || stock < 0) {
    throw new AppError(400, 'stock must be a non-negative number')
  }

  const item = await repository.updatePharmacyStock(id, {
    stockUnits: Math.round(stock),
    lastRestocked: new Date().toISOString(),
  }, organizationId)
  if (!item) {
    throw new AppError(404, 'Pharmacy item not found')
  }
  await auditService.log({
    actorId,
    actionType: 'pharmacy_stock_updated',
    entityType: 'pharmacy_inventory',
    entityId: id,
    description: 'Pharmacy stock updated',
    organizationId,
  })
  return item
}
