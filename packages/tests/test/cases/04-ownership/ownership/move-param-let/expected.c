#include "runtime.h"

typedef struct { String tag; } Inner;

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

void fwd_Inner(Inner p) {
    Inner b = p;
    tsc_out_string(b.tag);
    tsc_out_ch('\n');
    Inner_free(&b);
    Inner_free(&p);
}

void _tsc_main(void) {
    fwd_Inner(Inner_new(STR_LIT("bolt")));
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
