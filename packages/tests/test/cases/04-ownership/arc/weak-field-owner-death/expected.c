#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; int32_t v; } Target;
typedef struct { Target *t; } Holder;

static void Holder_free(Holder *self) {
    if (!self) return;
    tsc_weak_release(self->t);
}

void run(void) {
    Target *tgt = tsc_arc_alloc(sizeof(Target));
    tgt->v = 5;
    Holder h = {0};
    h.t = tsc_weak_create(tgt);
    tsc_out_i32(tgt->v);
    tsc_out_ch('\n');
    Holder_free(&h);
    tsc_arc_release(tgt);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    run();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
