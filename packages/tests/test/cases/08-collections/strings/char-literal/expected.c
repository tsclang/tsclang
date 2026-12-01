#include "runtime.h"

int main(void) {
    TSC_INIT();
    const uint8_t c = 65U;
    tsc_out_u32((unsigned)c);
    tsc_out_ch('\n');
    return 0;
}
