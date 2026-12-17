#include "runtime.h"

typedef struct { int32_t _refcount; int32_t _weakcount; String s; } Inner;
typedef struct { Inner *inner; } Owner;

static Inner Inner_new(String s) {
    Inner self = {0};
    { String _tsc_tmp = s; tsc_string_retain(_tsc_tmp); tsc_string_release(self.s); self.s = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->s);
}

static Owner Owner_new(void) {
    Owner self = {0};
    { if (self.inner != NULL) { Inner_free(self.inner); tsc_arc_release(self.inner); }; self.inner = NULL; }
    return self;
}

static void Owner_free(Owner *self) {
    if (!self) return;
    if (self->inner != NULL) { Inner_free(self->inner); tsc_arc_release(self->inner); }
}

void probe(void) {
    Owner o = Owner_new();
    { Inner *_tsc_arc_0 = tsc_arc_alloc(sizeof(Inner));
      *_tsc_arc_0 = Inner_new(STR_LIT("hello"));
      _tsc_arc_0->_refcount = 1;
      if (o.inner != NULL) { Inner_free(o.inner); tsc_arc_release(o.inner); };
      o.inner = _tsc_arc_0; }
    Inner *got = o.inner;
    if (got != NULL) {
        tsc_out_string(got->s);
        tsc_out_ch('\n');
    }
    Owner_free(&o);
}

int main(void) {
    TSC_INIT();
    (void)printf("before=%u\n", (unsigned)tsc_debug_live_arcs());
    probe();
    (void)printf("after=%u\n", (unsigned)tsc_debug_live_arcs());
    return 0;
}
