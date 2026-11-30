#include "runtime.h"

int main(void) {
    TSC_INIT();
    const bool flag = false;
    String label = {0};
    if (!flag) { label = STR_LIT("off"); }
    else { label = STR_LIT("on"); }
    printf("%s\n", label.data);
    return 0;
}
