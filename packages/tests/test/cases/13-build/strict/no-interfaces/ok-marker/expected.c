#include "runtime.h"

typedef struct { int32_t x; } Data;

int main(void) {
    TSC_INIT();
    tsc_out_str("ok\n");
    return 0;
}
