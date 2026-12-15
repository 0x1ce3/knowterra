"""Teacher-readable offline reference for the supplied 10 decks, never imported by the app.

Each entry is a reference learning target with its source span, not a splitting
algorithm. Indentation represents classification. B denotes the continuation
file of the same chapter. @ binds the verbatim heading from the source
index. Only valid for these specific slides.
"""
import re
from textwrap import dedent

OUTLINES = {
    "1": """
    数据结构与算法 1-9,15,16,36
      衣柜分类与数据组织 10-14
      数据结构的定义与用途 17-21 @1. What is Data structure?
      数据结构的表示 22-23 @2. How to present Data structures?
        抽象数据类型 23-24
        数据结构的具体实现 25-26
      算法与基本性质 27-29 @3. What is algorithm?
      数据结构与算法的关系 30-31 @4. Data structure vs Algorithm.
      数据结构的选择与代价 32-35 @5. How to select efficient Data structures and algorithms?
    """,
    "2": """
    数学基础 37-38
      集合与记号 37 @Set (集合)concepts and notation.
      递归 37 @Recursion (递归)
      数学归纳证明 37 @Induction Proofs （归纳证明）
      对数公式 37 @Logarithms （对数公式）
      求和公式 37 @Summations （求和公式）
    """,
    "3": """
    算法分析 39,79-80
      算法分析的目的 39-40 @Why we need algorithm analysis?
      增长率分析 41-42 @Growth rate Analysis
        运行时间与增长曲线 43-47
        最好、最坏与平均情况 48-49
        硬件提速与算法改进 50
      渐近分析 51-53 @Asymptotic Algorithm Analysis
        渐近上界 O 54-58 @3.1 Big-Oh
        渐近下界 Ω 59-62 @3.2 Big-Omega
        渐近紧界 Θ 63-65 @3.3 Theta notation
        渐近化简法则 66-67 @3.4 Simplifing rules
          复杂度推演 68-71
          二分查找的复杂度 72-73
          多重循环与运算代价 74
      问题分析 75-76 @Problem analysis
        问题的求解代价 76-77
        空间分析 78
    """,
    "4": """
    线性表、栈与队列 1,58,B1,B24,B45
      线性表 2 @1. Lists
        线性表的定义 3-5 @1.1 Definition of lists
        线性表抽象数据类型 6-12 @1.2 ADT of lists
        线性表的实现 13-14 @1.3 Basic Implementation of Lists
          顺序表 15-16 @1.3.1 Array-based List
            数组布局与位置移动 17-21
            插入、删除与存储内容 22-24
          单链表 25-26 @1.3.2 Linked List
            链表结点与初始化 27-30
            链表的插入与追加 31-36
            删除与位置查找 37-41
          顺序表和链表的时空比较 42-44 @1.3.3 Comparison
        空闲链表 45-50 @1.4 Free list
        双向链表 51-57 @1.5 Double Linked List
      栈 B2 @2. Stacks
        后进先出 B3 @2.1 Definition of Stacks
        栈的抽象数据类型 B4-B5 @2.2 ADT of Stacks
        栈的实现 B6 @2.3 Basic Implementation of Stacks
          顺序栈 B7-B11 @2.3.1 Array-based Stack
          链栈 B12-B18 @2.3.2 Linked Stack
        栈的应用 B19 @2.4 Application of stacks
          子程序调用与递归消除 B20-B22
          括号匹配 B23
      队列 B25 @3. Queues
        先进先出 B26 @3.1 Definition of Queues
        队列的抽象数据类型 B27-B28 @3.2 ADT of Queues
        队列的实现 B29 @3.3 Basic Implementation of Queues
          循环队列 B30-B31 @3.3.1 Array-based Queues
            循环下标与判空判满 B32-B34
            入队、出队与队首访问 B35-B39
          链队列 B40-B41 @3.3.2 Linked Queues
        异步协作与队列应用 B42-B44 @3.4 Application of Queues
    """,
    "5": """
    二叉树 1,35,B1,B90
      二叉树的定义与性质 2-4 @5.1 Definitions and Properties
        严格二叉树与叶结点定理 5-6
        完全二叉树 7
      二叉树抽象数据类型 8-10 @5.2 Binary Tree ADT
      二叉树遍历 17 @5.2 Binary Tree Traversals
        先序遍历 18-20
        中序遍历 18-19,21
        后序遍历 18-19,21
        非递归遍历 22-24
      二叉树的实现 11 @5.3 Binary Tree Implementations
        链式表示 12 @5.3.1 Link-based
          二叉树结点的实现 13-16 @5.3 Binary Tree Node Implementations
          指针的空间开销 25-26
          统计子树结点 27-28
        数组表示 29-34 @5.3.2 Array-based
      二叉搜索树 B2-B5 @5.4 Binary Search Trees
        二叉搜索树查找 B6-B7
        插入算法 B8-B10
        删除算法 B11-B18
        操作代价与综合练习 B19-B21
      堆与优先队列 B22-B26 @5.5 Heaps and Priority Queues
        堆序与搜索树的区别 B27-B30
        堆的数组表示 B31-B37
        插入与上浮 B38-B42
        建堆 B43
          逐次插入建堆 B44-B45
          自底向上建堆与下沉 B46-B52
          建堆代价 B53
        移除最大值与指定元素 B54-B56
        优先队列调度 B57-B58
        堆排序推演 B59-B61
        海量数据的 Top K B62-B63
        多路有序归并 B64-B65
      哈夫曼编码树 B66 @5.6 Huffman Coding Trees
        频率与变长编码 B67-B70
        哈夫曼树构造与编码 B71-B74
        期望码长与编码效率 B75-B77
        结点类型与树的实现 B78-B84
        有序链表建树与应用 B85-B89
    """,
    "6": """
    一般树 1,53
      一般树的定义与术语 2-4 @6.1 Definitions and Terminology
        森林 5
        一般树遍历 6-7
      一般树抽象数据类型 8-11 @6.2 General Tree ADT
      一般树的实现 12-13 @6.3 General Tree Implementations
        双亲指针表示 14-15 @Parent Pointer
          并查集的查找与合并 16-21
          加权合并 22-27
          路径压缩 28-31
        孩子表表示 32
          数组孩子表 33 @Array-based Children List
          链式孩子表 34-36 @Linked Children List
        左孩子右兄弟表示 37
          数组实现 38-39 @Array-based Left-child/Right-sibling
          链式实现 40-41 @Linked Left-child/Right-sibling
        一般树转二叉树 42-44 @6.3 Binary Tree Implementations
        多叉树与八叉树 45-46
        顺序表示与练习 47-52 @Sequential Implementation
    """,
    "7": """
    内部排序 1,101
      排序术语与记号 2-3 @7.1 Terminology and notation
      三种平方阶排序 4,20 @7.2 Three \uf051(n2) Sorting Algorithms
        插入排序 5-8 @Insertion Sort
        冒泡排序 9-14 @Bubble Sort
        选择排序 15-19,22 @Selection Sort
      希尔排序 21,23-30 @7.3 Shell Sort
      快速排序 31-32 @7.4 Quick Sort
        枢轴选择与分区 33-38
        快排代价与优化 39-42
      归并排序 43-44 @7.5 Merge Sort
        分治与归并推演 45-52
        辅助数组与归并代码 53-63
        归并优化与代价 64-74
      堆排序 75-84 @7.6 Heap Sort
      箱排序与基数排序 85 @7.7 BinSort and Radix Sort
        箱排序 86-91
        基数排序 92-94
      排序算法实验比较 95-96 @7.8 Empirical Comparison of Sorting Algorithms
      排序下界与决策树证明 97-100 @7.9 Lower bounds for Sorting
    """,
    "9": """
    查找 1,66
      成功与失败查找 2-4 @Search definition
      有序数组查找 5-6 @Searching sorted arrays
      自组织线性表 7-13 @Searching with Self-organizing lists
      集合查找 14-15 @Searching in Sets
      散列查找 16-19 @Searching with Hashing
        散列函数 20-21
          整数键散列 22-23
          字符串键散列 24-33
        冲突处理 34-36
          开散列与链式存储 37-38
          闭散列与探查 39-40,44
          桶式散列 41-43
          线性探查与聚集 45-48
          伪随机与二次探查 49-53
          双散列 54
        闭散列表的操作 55
          散列插入 56-57
          散列查找过程 58-59
          删除与墓碑 60-63
        闭散列性能分析 64-65
    """,
    "10": """
    索引 1,75
      索引的作用与索引文件 2-4 @Why indexing
      线性索引 5-8 @Linear Indexing
      树形索引 9-12 @Tree indexing
      2-3 树 13-15 @2-3 Trees
        2-3 树查找 16
        插入与结点分裂推演 17-21
        结点结构与递归插入 22-32
        分裂结果向上传递 33-41
        分裂代码与改进 42-48
      B 树 49 @B Trees
        B 树的定义与搜索 50-53
        B+ 树 54-55
          B+ 树插入 56-61
          B+ 树删除 62-68
        索引代价与综合练习 69-74
    """,
    "11": """
    图 1,102
      图的定义 2-5 @Graph Definition
        路径与环 6-7
        子图与有向无环图 8-10
        连通分量 11-12
      图的实现 13-18 @Graph Implementations
        邻接矩阵 19-20
        邻接表 21-23
      图的遍历 24-26 @Graph Traversals
        深度优先搜索 27-30
        广度优先搜索 31-40
        两种遍历的应用 41
        拓扑排序 42-47
      最短路径 48-51 @Shortest-paths Problems
        单源最短路径 52-53
          Dijkstra 算法 54-58
          松弛过程与代码 59-65
          最小距离顶点与堆优化 66-77
        所有顶点对最短路径 78-80
          中间顶点与递推 81-83
          Floyd 算法推演 84-90
      最小生成树 91-93 @Minimum-Cost Spanning Trees
        Prim 算法 94-96
        Kruskal 算法 97-101
    """,
}


# Offsets convert citations into the loader's source keys for these exact files.
OFFSETS = {"1": (0,), "2": (0,), "3": (0,), "4": (80, 138), "5": (183, 218),
           "6": (308,), "7": (361,), "9": (462,), "10": (528,), "11": (603,)}


def chapter_draft(prompt):
    chapter = re.search(r"课件原章 (\d+) ", prompt)[1]

    labels = set(map(int, re.findall(r"^\[来源 (\d+)\]", prompt, re.M)))
    stack, nodes = [], []
    for line in dedent(OUTLINES[chapter]).strip().splitlines():
        depth = (len(line) - len(line.lstrip())) // 2
        text, _, heading = line.strip().partition(" @")
        title, span = text.rsplit(" ", 1)
        refs = []
        for piece in span.split(","):
            file, first, last = re.fullmatch(r"(B?)(\d+)(?:-B?(\d+))?", piece).groups()
            base = OFFSETS[chapter][int(bool(file))]
            refs.extend(base + n for n in range(int(first), int(last or first) + 1))
        if set(refs) - labels:
            raise ValueError(f"{title} 引用不属于本章")
        parent = stack[depth - 1] if depth else None
        if depth > 1:
            parent["level"] = "section"
        summary = "仅目录提及 · " if chapter == "2" else "离线知识目标 · "
        node = dict(id=f"n{len(nodes)}", title=title, summary=summary + title,
                    level="leaf" if depth else "chapter", parent_id=parent and parent["id"],
                    headings=[heading] if heading else [], source_pages=refs)
        stack[depth:] = [node]
        nodes.append(node)
    title = nodes[0]["title"]
    return dict(title=title, description="离线分类对照", edges=[],
                regions=[dict(id="r", title=title, summary="保留课件分类", nodes=nodes)])


def cross_links(catalog):
    ids = {n["title"]: n["id"] for n in catalog}
    links = [("栈", "非递归遍历", "显式栈代替递归调用"),
             ("堆与优先队列", "堆排序", "反复取出堆顶"),
             ("队列", "广度优先搜索", "按发现顺序访问"),
             ("并查集的查找与合并", "Kruskal 算法", "判断是否成环")]
    return [dict(source=ids[a], target=ids[b], label=why)
            for a, b, why in links if a in ids and b in ids]


def course_domains(catalog):
    # Mock only the Reduce response. The production validator knows no subject names.
    ids = {n["title"]: n["id"] for n in catalog}
    result = []
    for title, relation, summary, pairs in [
        ("基础与算法分析", "shared_problem", "从描述数据到用数学工具比较算法代价，如何选取合适的实现？",
         [("数据结构与算法", "算法与基本性质"), ("数学基础", "递归"), ("算法分析", "渐近分析")]),
        ("树", "shared_concept", "二叉树和一般树都表达层次关系。对比两种树的分支限制、表示和遍历。",
         [("二叉树", "二叉树的实现"), ("一般树", "一般树的实现")]),
        ("查找与索引", "shared_problem", "如何定位目标记录？先看查找策略，再看索引如何减少访问次数。",
         [("查找", "散列查找"), ("索引", "树形索引")]),
    ]:
        if all(chapter in ids for chapter, _ in pairs):
            result.append(dict(title=title, relation=relation, summary=summary,
                               chapter_ids=[ids[c] for c, _ in pairs], evidence_ids=[ids[t] for _, t in pairs]))
    assigned = {key for g in result for key in g["chapter_ids"]}
    result.extend({"chapter_ids": [n["id"]]} for n in catalog if n["level"] == "chapter" and n["id"] not in assigned)
    return result
