#include "runtime.h"

int main(void) {
    TSC_INIT();
    String s = STR_LIT("hello world");
    tsc_out_string(s);
    tsc_out_ch('\n');
    tsc_string_release(s);
    return 0;
}
