#include "runtime.h"

typedef struct { int32_t x; } Foo;

int main(void) {
    TSC_INIT();
    Foo f = { .x = 0 };
    if (1) {
        tsc_out_str("always\n");
    }
    return 0;
}
