#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("a ");
    tsc_out_f64(1.0);
    tsc_out_ch(' ');
    tsc_out_str("b\n");
    return 0;
}
