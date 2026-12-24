#include "runtime.h"

typedef struct { String tag; } Inner;
typedef struct { Inner inner; } Holder;

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static Holder Holder_new(void) {
    Holder self = {0};
    { Inner _tsc_tmp = Inner_new(STR_LIT("d")); Inner_free(&self.inner); self.inner = _tsc_tmp; }
    return self;
}

static void Holder_free(Holder *self) {
    if (!self) return;
    Inner_free(&self->inner);
}

void _tsc_main(void) {
    Inner v = Inner_new(STR_LIT("bolt"));
    Holder h = Holder_new();
    { Inner _tsc_tmp = v; tsc_string_retain(_tsc_tmp.tag); Inner_free(&h.inner); h.inner = _tsc_tmp; }
    tsc_out_string(h.inner.tag);
    tsc_out_ch('\n');
    Holder_free(&h);
    Inner_free(&v);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
