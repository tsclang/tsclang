#include "runtime.h"

typedef struct { int32_t value; } Box;

static Box Box_new(int32_t v) {
    Box self = {0};
    self.value = v;
    return self;
}

void _tsc_main(void) {
    Box b = Box_new(1);
    {
        Box *m = &b;
        m->value = 5;
    }
    const Box *r = &b;
    tsc_out_i32(r->value);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
