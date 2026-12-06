#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("a ");
    tsc_out_i32(1);
    tsc_out_ch(' ');
    tsc_out_str("b\n");
    return 0;
}
