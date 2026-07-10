import type { ToolDefinition } from '../types'

export function toUltravoxToolSchemas(tools: ToolDefinition[]) {
  return tools.map((tool) => ({
    temporaryTool: {
      modelToolName: tool.name,
      description: tool.description,
      dynamicParameters: [],
      staticParameters: [],
      automaticParameters: [],
      requirements: { http: { baseUrlPattern: process.env.API_BASE_URL ?? 'http://localhost:8000' } },
    },
  }))
}
