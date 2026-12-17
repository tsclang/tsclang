#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; String s; } Inner;

static Inner Inner_new(String s) {
    Inner self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.s); self.s = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->s);
}

void probe(void) {
    Inner *x = tsc_arc_alloc(sizeof(Inner));
    *x = Inner_new(STR_LIT("hello"));
    x->_refcount = 1;
    tsc_out_string(x->s);
    tsc_out_ch('\n');
    Inner_free(x); tsc_arc_release(x);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
