#include "runtime.h"

int main(void) {
    TSC_INIT();
    uint8_t buf[256] = {0};
    tsc_out_u64((uint64_t)(size_t)256);
    tsc_out_ch('\n');
    return 0;
}
