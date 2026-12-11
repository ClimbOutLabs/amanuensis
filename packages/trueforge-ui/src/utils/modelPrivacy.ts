/**
 * Reads the private-by-declaration flag a model row may carry. The flag is not yet on
 * the picker port type owned by `@truefoundry/assistant-ui-runtime`; the trueforge
 * adapter adds it when the server says the user designated the model private for its
 * current destination. Absent or malformed reads as not designated (external).
 */
export function isModelDesignatedPrivate(model: object): boolean {
  if (!('privacyDesignatedPrivate' in model)) {
    return false;
  }
  return model.privacyDesignatedPrivate === true;
}

/** The designated-private model names in one catalog list, for classification lookups by FQN. */
export function designatedPrivateModelNames(models: readonly object[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const model of models) {
    if (!isModelDesignatedPrivate(model)) {
      continue;
    }
    if ('name' in model && typeof model.name === 'string') {
      names.add(model.name);
    }
  }
  return names;
}
