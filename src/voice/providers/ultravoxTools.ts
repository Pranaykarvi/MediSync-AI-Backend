import type { ToolDefinition } from '../types'

/**
 * Map MediSync voice tools to Ultravox temporary tools.
 * Use client tools — tool execution is handled by our voice runtime via
 * transcript turns, not Ultravox HTTP callbacks (which cannot reach localhost).
 */
export function toUltravoxToolSchemas(tools: ToolDefinition[]) {
  return tools.map((tool) => ({
    temporaryTool: {
      modelToolName: tool.name,
      description: tool.description,
      dynamicParameters: [
        {
          name: 'payload',
          location: 'PARAMETER_LOCATION_BODY',
          schema: tool.parameters ?? {
            type: 'object',
            description: `Arguments for ${tool.name}`,
            additionalProperties: true,
          },
          required: false,
        },
      ],
      staticParameters: [],
      automaticParameters: [],
      client: {},
    },
  }))
}
