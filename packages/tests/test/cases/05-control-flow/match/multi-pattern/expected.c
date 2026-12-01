#include "runtime.h"

int main(void) {
    TSC_INIT();
    const int32_t n = 2;
    String s = {0};
    if (n == 1 || n == 2 || n == 3) { s = STR_LIT("low"); }
    else { s = STR_LIT("high"); }
    tsc_out_string(s);
    tsc_out_ch('\n');
    return 0;
}
