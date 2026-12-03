#include "runtime.h"

typedef struct { String name; } Inner;
typedef struct { Inner inner; } Outer;

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->name);
}

static void Outer_free(Outer *self) {
    if (!self) return;
    Inner_free(&self->inner);
}

int main(void) {
    TSC_INIT();
    Outer o = {0};
    { Inner _tsc_tmp = (Inner){0}; Inner_free(&o.inner); o.inner = _tsc_tmp; }
    { String _tsc_tmp = STR_LIT("hello"); tsc_string_retain(_tsc_tmp); tsc_string_release(o.inner.name); o.inner.name = _tsc_tmp; }
    tsc_out_string(o.inner.name);
    tsc_out_ch('\n');
    Outer_free(&o);
    return 0;
}
