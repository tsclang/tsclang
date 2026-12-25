#include "runtime.h"

typedef struct { int32_t value; } Box;

static Box Box_new(int32_t v) {
    Box self = {0};
    self.value = v;
    return self;
}

void toRef_ref_Box(const Box *x) {
    tsc_out_i32(x->value);
    tsc_out_ch('\n');
}

void fwd_ref_Box(const Box *x) {
    toRef_ref_Box(x);
}

void _tsc_main(void) {
    Box u = Box_new(7);
    fwd_ref_Box(&u);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
