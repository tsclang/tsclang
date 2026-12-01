#include "runtime.h"

int main(void) {
    TSC_INIT();
    bool a = true;
    bool b = false;
    a &= b;
    tsc_out_bool(a);
    tsc_out_ch('\n');
    return 0;
}
