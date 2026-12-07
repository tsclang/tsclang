#include "runtime.h"

typedef struct { String tag; } Inner;
typedef struct { Inner inner; } Outer;

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static Outer Outer_new(Inner i) {
    Outer self = {0};
    { Inner _tsc_tmp = i; tsc_string_retain(_tsc_tmp.tag); Inner_free(&self.inner); self.inner = _tsc_tmp; }
    Inner_free(&i);
    return self;
}

void look_ref_Inner(const Inner *x) {
    tsc_out_string(x->tag);
    tsc_out_ch('\n');
}

static void Outer_peek(const Outer *self) {
    look_ref_Inner(&self->inner);
}

static void Outer_free(Outer *self) {
    if (!self) return;
    Inner_free(&self->inner);
}

void _tsc_main(void) {
    Outer o = Outer_new(Inner_new(STR_LIT("bolt")));
    Outer_peek(&o);
    Outer_free(&o);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
