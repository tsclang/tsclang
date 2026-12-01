#include "runtime.h"

int main(void) {
    TSC_INIT();
    char c = 97U;
    int32_t x = 3;
    c &= x;
    tsc_out_ch(c);
    tsc_out_ch('\n');
    return 0;
}
