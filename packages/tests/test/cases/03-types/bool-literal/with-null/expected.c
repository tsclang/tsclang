#include "runtime.h"

typedef struct { bool has_value; bool value; } opt_bool;

int main(void) {
    TSC_INIT();
    const opt_bool a = {true, true};
    const opt_bool b = {false, 0};
    return 0;
}
