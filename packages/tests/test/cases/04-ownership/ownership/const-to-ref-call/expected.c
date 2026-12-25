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

static Box u = {0};

void _tsc_main(void) {
    toRef_ref_Box(&u);
}

int main(void) {
    TSC_INIT();
    u = Box_new(7);
    _tsc_main();
    return 0;
}
