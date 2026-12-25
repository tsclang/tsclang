#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Inner;
typedef struct { Inner *inner; } Owner;

static Owner Owner_new(void) {
    Owner self = {0};
    { Inner *_tsc_arc_0 = tsc_arc_alloc(sizeof(Inner));
      if (self.inner != NULL) { tsc_arc_release(self.inner); };
      self.inner = _tsc_arc_0; }
    self.inner->v = 3;
    return self;
}

Inner *mk_i32(int32_t v) {
    Inner *n = tsc_arc_alloc(sizeof(Inner));
    n->v = v;
    return n;
}

static void Owner_free(Owner *self) {
    if (!self) return;
    if (self->inner != NULL) { tsc_arc_release(self->inner); }
}

void run(void) {
    Inner *x = tsc_arc_alloc(sizeof(Inner));
    Inner *y = tsc_arc_alloc(sizeof(Inner));
    { if (y) tsc_arc_retain(y); if (x != NULL) { tsc_arc_release(x); } x = y; }
    tsc_out_i32(x->v);
    tsc_out_ch('\n');
    { Inner *_tsc_arc_r = mk_i32(5); if (x != NULL) { tsc_arc_release(x); } x = _tsc_arc_r; }
    tsc_out_i32(x->v);
    tsc_out_ch('\n');
    Owner o = Owner_new();
    { if (x != NULL) { tsc_arc_release(x); } x = o.inner; }
    tsc_out_i32(x->v);
    tsc_out_ch('\n');
    Owner_free(&o);
    tsc_arc_release(y);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
