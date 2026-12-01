#include "runtime.h"

int main(void) {
    TSC_INIT();
    tsc_err_str("something went wrong\n");
    return 0;
}
