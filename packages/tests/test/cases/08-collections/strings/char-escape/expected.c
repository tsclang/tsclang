#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint8_t nl = 10U;
    tsc_out_u32((unsigned)nl);
    tsc_out_ch('\n');
    return 0;
}
