#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Inner;
typedef struct { Inner *inner; } Owner;

static Owner Owner_new(void) {
    Owner self = {0};
    { Inner *_tsc_arc_0 = tsc_arc_alloc(sizeof(Inner));
      if (self.inner != NULL) { tsc_arc_release(self.inner); };
      self.inner = _tsc_arc_0; }
    self.inner->v = 9;
    return self;
}

static void Owner_free(Owner *self) {
    if (!self) return;
    if (self->inner != NULL) { tsc_arc_release(self->inner); }
}

void run(void) {
    Owner o = Owner_new();
    Inner *y = tsc_arc_alloc(sizeof(Inner));
    { if (y != NULL) { tsc_arc_release(y); } y = o.inner; }
    tsc_out_i32(y->v);
    tsc_out_ch('\n');
    Owner_free(&o);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
