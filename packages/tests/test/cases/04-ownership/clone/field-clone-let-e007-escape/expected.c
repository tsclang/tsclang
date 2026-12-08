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

static Inner Inner_clone(const Inner *self) {
    Inner _r = *self;
    tsc_string_retain(_r.tag);
    return _r;
}

void take_Inner(Inner x) {
    tsc_out_string(x.tag);
    tsc_out_ch('\n');
    Inner_free(&x);
}

static void Outer_go(const Outer *self) {
    Inner b = Inner_clone(&self->inner);
    take_Inner(b);
    b = (Inner){0};
    Inner_free(&b);
}

static void Outer_free(Outer *self) {
    if (!self) return;
    Inner_free(&self->inner);
}

int main(void) {
    TSC_INIT();
    String _arg_0 = tsc_string_concat(STR_LIT("bo"), STR_LIT("lt"));
    Outer o = Outer_new(Inner_new(_arg_0));
    tsc_string_release(_arg_0);
    Outer_go(&o);
    Outer_free(&o);
    return 0;
}
