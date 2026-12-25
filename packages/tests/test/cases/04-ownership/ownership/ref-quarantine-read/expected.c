#include "runtime.h"

typedef struct { int32_t value; } Box;

static Box Box_new(int32_t v) {
    Box self = {0};
    self.value = v;
    return self;
}

const Box *getRef_ref_Box(const Box *b) {
    return b;
}

void _tsc_main(void) {
    Box box = Box_new(7);
    const Box *r = getRef_ref_Box(&box);
    tsc_out_i32(box.value);
    tsc_out_ch('\n');
    tsc_out_i32(r->value);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
