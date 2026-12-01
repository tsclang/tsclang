#include "runtime.h"

typedef struct { uint8_t x; } Foo;

int main(void) {
    TSC_INIT();
    Foo f = { .x = 0 };
    uint16_t b = f.x;
    tsc_out_u32((unsigned)b);
    tsc_out_ch('\n');
    return 0;
}
