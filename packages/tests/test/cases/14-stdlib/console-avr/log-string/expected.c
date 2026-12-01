#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_out_str("hello\n");
    return 0;
}
