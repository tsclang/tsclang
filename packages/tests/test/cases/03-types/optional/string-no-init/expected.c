#include "runtime.h"

int main(void) {
    TSC_INIT();
    String s = STR_LIT("");
    tsc_out_string(s);
    tsc_out_ch('\n');
    return 0;
}
