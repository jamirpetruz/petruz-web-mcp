// Formato comum das ferramentas: cada arquivo exporta { nome, config, handler }.

/** Anotações MCP: todas as ferramentas só leem o banco. */
export const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export function definirFerramenta(nome, config, handler) {
  return { nome, config: { annotations: RO, ...config }, handler };
}
