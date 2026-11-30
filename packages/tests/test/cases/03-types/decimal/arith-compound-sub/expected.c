#include "runtime.h"

int main(void) {
    TSC_INIT();
    d32_t a = 50000;
    a = (d32_t)((uint32_t)a - (uint32_t)15000);
    return 0;
}
