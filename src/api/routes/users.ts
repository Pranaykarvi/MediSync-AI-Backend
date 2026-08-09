import { Router } from 'express'
import { asyncHandler } from '../../middleware/errorHandler'
import * as userService from '../../services/userService'
import { routeParam } from '../../lib/routeParams'

const router = Router()

router.get(
  '/me',
  asyncHandler(async (req, res) => {
    const userId = req.auth?.userId ?? 'dev-user'
    res.json(await userService.getCurrentUser(userId))
  })
)

router.post(
  '/me/complete-password-reset',
  asyncHandler(async (req, res) => {
    const userId = req.auth?.userId ?? 'dev-user'
    res.json(await userService.completePasswordReset(userId))
  })
)

router.put(
  '/me',
  asyncHandler(async (req, res) => {
    const userId = req.auth?.userId ?? 'dev-user'
    const actorId = req.auth?.userId ?? 'system'
    res.json(await userService.updateCurrentUser(userId, req.body, actorId))
  })
)

router.get(
  '/org',
  asyncHandler(async (req, res) => {
    res.json(await userService.getOrgMembers(req.tenantOrgId))
  })
)

router.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await userService.listUsers(req.tenantOrgId))
  })
)

router.post(
  '/invite',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const member = await userService.inviteUser(
      req.body.email,
      req.body.role,
      req.tenantOrgId,
      actorId,
      req.body.name
    )
    res.status(201).json({ message: 'Invite sent', email: req.body.email, ...member })
  })
)

router.patch(
  '/:id/role',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    const updated = await userService.updateUserRole(routeParam(req.params.id), req.body.role, actorId)
    res.json(updated)
  })
)

router.patch(
  '/:id/deactivate',
  asyncHandler(async (req, res) => {
    const actorId = req.auth?.userId ?? 'system'
    await userService.deactivateUser(routeParam(req.params.id), actorId)
    res.status(204).send()
  })
)

export default router
