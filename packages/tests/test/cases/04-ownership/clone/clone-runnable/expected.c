#include "runtime.h"

typedef struct { String tag; int32_t n; } Inner;

static Inner Inner_new(String t) {
    Inner self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    self.n = 7;
    return self;
}

static void Inner_free(Inner *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

void use_Inner(Inner x) {
    tsc_out_string(x.tag);
    tsc_out_ch('\n');
    tsc_out_i32(x.n);
    tsc_out_ch('\n');
    Inner_free(&x);
}

static Inner Inner_clone(const Inner *self) {
    Inner _r = *self;
    tsc_string_retain(_r.tag);
    return _r;
}

int main(void) {
    TSC_INIT();
    String _arg_0 = tsc_string_concat(STR_LIT("bo"), STR_LIT("lt"));
    Inner a = Inner_new(_arg_0);
    tsc_string_release(_arg_0);
    Inner b = Inner_clone(&a);
    use_Inner(b);
    b = (Inner){0};
    use_Inner(a);
    a = (Inner){0};
    Inner_free(&b);
    Inner_free(&a);
    return 0;
}
