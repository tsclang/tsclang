#include "runtime.h"

typedef struct { int32_t value; } Box;

static Box Box_new(int32_t v) {
    Box self = {0};
    self.value = v;
    return self;
}

void toMut_mut_Box(Box *x) {
    x->value = (int32_t)((uint32_t)x->value + (uint32_t)1);
}

void fwd_mut_Box(Box *x) {
    toMut_mut_Box(x);
}

void _tsc_main(void) {
    Box u = Box_new(6);
    fwd_mut_Box(&u);
    tsc_out_i32(u.value);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
