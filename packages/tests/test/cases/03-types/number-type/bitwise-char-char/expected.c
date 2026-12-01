#include "runtime.h"

int main(void) {
    TSC_INIT();
    char a = 97U;
    char b = 98U;
    char r1 = a & b;
    char r2 = ~a;
    tsc_out_ch(r1);
    tsc_out_ch('\n');
    tsc_out_ch(r2);
    tsc_out_ch('\n');
    return 0;
}
