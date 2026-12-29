
## Dependencies

`@echo/scene` is here because the runtime fetches the baked level, and the package
that bakes it owns the format: the artifact's type and the loader that reads it.
The alternative, the runtime resolving the asset registry itself — was rejected
because a registry change would then force a rebake of every level. The bake stays
a pure transform of the level, and the registry stays the runtime's own source of
truth.
