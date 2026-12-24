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

Inner make(void) {
    Inner v = Inner_new(STR_LIT("bolt"));
    return v;
}

void _tsc_main(void) {
    Inner v = make();
    tsc_out_string(v.tag);
    tsc_out_ch('\n');
    Inner_free(&v);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
