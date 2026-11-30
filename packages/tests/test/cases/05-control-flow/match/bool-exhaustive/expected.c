#include "runtime.h"

int main(void) {
    TSC_INIT();
    const bool flag = true;
    String label = {0};
    if (flag) { label = STR_LIT("yes"); }
    else { label = STR_LIT("no"); }
    printf("%s\n", label.data);
    return 0;
}
