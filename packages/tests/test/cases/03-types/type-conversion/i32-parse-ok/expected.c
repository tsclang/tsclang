#include "runtime.h"

int main(void) {
    TSC_INIT();
    int32_t n = tsc_i32_parse(STR_LIT("42"));
    tsc_out_i32(n);
    tsc_out_ch('\n');
    return 0;
}
