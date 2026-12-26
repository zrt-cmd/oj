#!/usr/bin/env python3
"""Generate 32 original Chinese stdio problems aligned with classic algorithm/interview topics,
with reference-verified public & private test cases.
"""
import json
import subprocess
import sys
from pathlib import Path

OUT_PATH = Path('problem_packs/gzist_cn_hot_original.json')

# Each spec: (slug, title, difficulty, tags, statement, inp, out, constraints, ref_code, pub_ins, priv_ins)
SPECS = [
    (
        'gz-hot-01-max-subarray', '最大连续子数组和', 'easy', ['动态规划', '数组', '前缀和'],
        '给定长度为 n 的整数数组，求非空连续子数组元素之和的最大值。',
        '第一行整数 n；第二行 n 个整数。', '一行一个整数。', '1 ≤ n ≤ 10^5，|a_i| ≤ 10^4',
        'n=int(input()); a=list(map(int,input().split()))\ncur=best=a[0]\nfor x in a[1:]:\n cur=max(x,cur+x); best=max(best,cur)\nprint(best)\n',
        ['9\n-2 1 -3 4 -1 2 1 -5 4\n', '1\n-5\n'],
        ['5\n-1 -2 -3 -4 -5\n', '6\n5 4 -1 7 8 -2\n', '4\n0 0 0 0\n', '5\n10 -20 15 -2 10\n'],
    ),
    (
        'gz-hot-02-move-zeros', '保持相对顺序移动零', 'easy', ['双指针', '数组'],
        '给定长度为 n 的整数数组，将所有 0 移动到数组末尾，同时保持非零元素的原有相对顺序，输出调整后的数组。',
        '第一行整数 n；第二行 n 个整数。', '一行 n 个整数，以单个空格分隔。', '1 ≤ n ≤ 10^5',
        'n=int(input()); a=list(map(int,input().split()))\nres=[x for x in a if x!=0]+[0]*a.count(0)\nprint(*res)\n',
        ['5\n0 1 0 3 12\n'],
        ['1\n0\n', '4\n0 0 0 1\n', '5\n1 2 3 4 5\n', '6\n0 5 0 0 -3 2\n'],
    ),
    (
        'gz-hot-03-majority-elem', '数组中的绝对众数', 'easy', ['数组', '哈希', '贪心'],
        '给定长度为 n 的整数数组，保证存在一个出现次数严格大于 n/2 的元素，请找出并输出该元素。',
        '第一行整数 n；第二行 n 个整数。', '一行一个整数。', '1 ≤ n ≤ 2×10^5',
        'n=int(input()); a=list(map(int,input().split()))\ncand=cnt=0\nfor x in a:\n if cnt==0: cand=x\n cnt+=1 if x==cand else -1\nprint(cand)\n',
        ['7\n2 2 1 1 1 2 2\n'],
        ['1\n99\n', '5\n3 3 4 2 3\n', '5\n-1 -1 2 -1 0\n'],
    ),
    (
        'gz-hot-04-single-number', '只出现一次的数字', 'easy', ['位运算', '数组'],
        '给定长度为 n（奇数）的整数数组，除某一个元素仅出现一次外，其余每个元素均出现两次。请找出那个只出现一次的元素。',
        '第一行整数 n；第二行 n 个整数。', '一行一个整数。', '1 ≤ n ≤ 2×10^5',
        'input(); r=0\nfor x in map(int,input().split()): r^=x\nprint(r)\n',
        ['5\n4 1 2 1 2\n'],
        ['1\n7\n', '7\n-3 5 -3 8 5 9 8\n', '3\n0 42 0\n'],
    ),
    (
        'gz-hot-05-stock-profit', '买卖股票的最佳时机', 'easy', ['贪心', '动态规划', '数组'],
        '给定某支股票连续 n 天的价格，你只能选择某一天买入并在之后的某一天卖出，求可获得的最大利润；若无法获利输出 0。',
        '第一行整数 n；第二行 n 个非负整数表示每日股价。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'input(); a=list(map(int,input().split()))\nmn=a[0]; ans=0\nfor x in a[1:]:\n ans=max(ans,x-mn); mn=min(mn,x)\nprint(ans)\n',
        ['6\n7 1 5 3 6 4\n', '5\n7 6 4 3 1\n'],
        ['1\n10\n', '4\n1 2 3 4\n', '6\n3 8 2 5 1 9\n'],
    ),
    (
        'gz-hot-06-climb-stairs', '爬楼梯方案数', 'easy', ['动态规划', '数学'],
        '楼梯共有 n 阶，每次可以爬 1 阶或 2 阶，求到达第 n 阶的不同方法数，答案对 10^9+7 取模。',
        '一行一个正整数 n。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'n=int(input()); M=10**9+7\na,b=1,1\nfor _ in range(n-1): a,b=b,(a+b)%M\nprint(b)\n',
        ['2\n', '3\n'],
        ['1\n', '10\n', '50\n', '1000\n'],
    ),
    (
        'gz-hot-07-house-robber', '相邻不可同选的最大收益', 'medium', ['动态规划'],
        '给定长度为 n 的非负整数数组，不能同时选取相邻的两个元素，求能选取元素的最大总和。',
        '第一行整数 n；第二行 n 个非负整数。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'input(); a=list(map(int,input().split()))\np2=p1=0\nfor x in a: p2,p1=p1,max(p1,p2+x)\nprint(p1)\n',
        ['4\n1 2 3 1\n', '5\n2 7 9 3 1\n'],
        ['1\n5\n', '2\n10 20\n', '6\n2 1 1 2 5 1\n'],
    ),
    (
        'gz-hot-08-coin-change', '最少硬币凑整', 'medium', ['动态规划'],
        '给定 n 种不同面额的硬币（每种数量无限）和总金额 amount，计算凑成总金额所需的最少硬币个数；若无法凑出输出 -1。',
        '第一行整数 n、amount；第二行 n 个正整数表示硬币面额。', '一行一个整数。', '1 ≤ n ≤ 50，0 ≤ amount ≤ 10^4',
        'n,amt=map(int,input().split()); coins=list(map(int,input().split()))\nINF=10**9; dp=[INF]*(amt+1); dp[0]=0\nfor c in coins:\n for v in range(c,amt+1):\n  if dp[v-c]+1<dp[v]: dp[v]=dp[v-c]+1\nprint(-1 if dp[amt]>=INF else dp[amt])\n',
        ['3 11\n1 2 5\n', '1 3\n2\n'],
        ['2 0\n1 2\n', '3 100\n1 5 25\n', '3 7\n2 4 6\n'],
    ),
    (
        'gz-hot-09-lis-length', '最长严格递增子序列', 'medium', ['动态规划', '二分查找'],
        '给定长度为 n 的整数数组，求其最长严格递增子序列的长度。',
        '第一行整数 n；第二行 n 个整数。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'import bisect\ninput(); tails=[]\nfor x in map(int,input().split()):\n i=bisect.bisect_left(tails,x)\n if i==len(tails): tails.append(x)\n else: tails[i]=x\nprint(len(tails))\n',
        ['8\n10 9 2 5 3 7 101 18\n'],
        ['5\n7 7 7 7 7\n', '6\n0 1 0 3 2 3\n', '5\n5 4 3 2 1\n'],
    ),
    (
        'gz-hot-10-lcs-length', '最长公共子序列', 'medium', ['动态规划', '字符串'],
        '给定两个仅由小写字母组成的字符串 s 和 t，求它们的最长公共子序列长度。',
        '两行，分别为字符串 s 和 t。', '一行一个整数。', '1 ≤ |s|, |t| ≤ 1000',
        's=input().strip(); t=input().strip()\ndp=[0]*(len(t)+1)\nfor ch in s:\n prev=0\n for j,c2 in enumerate(t,1):\n  tmp=dp[j]\n  dp[j]=prev+1 if ch==c2 else max(dp[j],dp[j-1])\n  prev=tmp\nprint(dp[-1])\n',
        ['abcde\nace\n', 'abc\ndef\n'],
        ['abc\nabc\n', 'abcbdab\nbdcaba\n', 'a\na\n'],
    ),
    (
        'gz-hot-11-edit-distance', '字符串最小编辑距离', 'hard', ['动态规划', '字符串'],
        '给定两个小写字母字符串 s 和 t，每次可执行插入、删除或替换单个字符的操作，求将 s 变为 t 的最少操作次数。',
        '两行，分别为字符串 s 和 t。', '一行一个整数。', '0 ≤ |s|, |t| ≤ 500',
        's=input().strip(); t=input().strip()\nn,m=len(s),len(t); dp=list(range(m+1))\nfor i in range(1,n+1):\n prev=dp[0]; dp[0]=i\n for j in range(1,m+1):\n  tmp=dp[j]\n  dp[j]=prev if s[i-1]==t[j-1] else 1+min(prev,dp[j],dp[j-1])\n  prev=tmp\nprint(dp[m])\n',
        ['horse\nros\n', 'intention\nexecution\n'],
        ['abc\nabc\n', 'a\nb\n', 'kitten\nsitting\n'],
    ),
    (
        'gz-hot-12-container-water', '盛水最多的容器', 'medium', ['双指针', '贪心'],
        '给定长度为 n 的非负整数数组 h，第 i 条垂线高度为 h[i]。选两条垂线与 x 轴构成容器，最大容积为 (j - i) × min(h[i], h[j])，求最大容积。',
        '第一行整数 n；第二行 n 个非负整数。', '一行一个整数。', '2 ≤ n ≤ 10^5',
        'input(); h=list(map(int,input().split()))\nl,r,ans=0,len(h)-1,0\nwhile l<r:\n ans=max(ans,(r-l)*min(h[l],h[r]))\n if h[l]<h[r]: l+=1\n else: r-=1\nprint(ans)\n',
        ['9\n1 8 6 2 5 4 8 3 7\n'],
        ['2\n1 1\n', '5\n4 3 2 1 4\n', '4\n0 0 0 0\n'],
    ),
    (
        'gz-hot-13-trap-rain', '柱状地形接雨水', 'hard', ['双指针', '单调栈', '数组'],
        '给定 n 个非负整数表示宽度为 1 的柱子高度，计算下雨后总共能接多少单位的雨水。',
        '第一行整数 n；第二行 n 个非负整数。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'input(); h=list(map(int,input().split()))\nl,r,lm,rm,ans=0,len(h)-1,0,0,0\nwhile l<r:\n if h[l]<h[r]:\n  lm=max(lm,h[l]); ans+=lm-h[l]; l+=1\n else:\n  rm=max(rm,h[r]); ans+=rm-h[r]; r-=1\nprint(ans)\n',
        ['12\n0 1 0 2 1 0 1 3 2 1 2 1\n'],
        ['6\n4 2 0 3 2 5\n', '3\n1 2 3\n', '1\n5\n'],
    ),
    (
        'gz-hot-14-three-sum-count', '三数之和为零的去重三元组数', 'medium', ['双指针', '排序'],
        '给定长度为 n 的整数数组，统计满足 a[i] + a[j] + a[k] == 0（i < j < k）且数值组合互不相同的三元组个数。',
        '第一行整数 n；第二行 n 个整数。', '一行一个整数。', '3 ≤ n ≤ 3000',
        'input(); a=sorted(map(int,input().split())); n=len(a); ans=0\nfor i in range(n-2):\n if i and a[i]==a[i-1]: continue\n l,r=i+1,n-1\n while l<r:\n  s=a[i]+a[l]+a[r]\n  if s==0:\n   ans+=1; l+=1; r-=1\n   while l<r and a[l]==a[l-1]: l+=1\n   while l<r and a[r]==a[r+1]: r-=1\n  elif s<0: l+=1\n  else: r-=1\nprint(ans)\n',
        ['6\n-1 0 1 2 -1 -4\n'],
        ['3\n0 0 0\n', '4\n0 0 0 0\n', '5\n1 2 3 4 5\n'],
    ),
    (
        'gz-hot-15-subarray-sum-k', '和为 K 的子数组个数', 'medium', ['前缀和', '哈希'],
        '给定长度为 n 的整数数组和整数 k，统计和等于 k 的连续子数组个数。',
        '第一行两个整数 n、k；第二行 n 个整数。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'from collections import defaultdict\nn,k=map(int,input().split()); cnt=defaultdict(int); cnt[0]=1; s=ans=0\nfor x in map(int,input().split()):\n s+=x; ans+=cnt[s-k]; cnt[s]+=1\nprint(ans)\n',
        ['3 2\n1 1 1\n', '3 3\n1 2 3\n'],
        ['4 0\n0 0 0 0\n', '5 0\n1 -1 1 -1 0\n'],
    ),
    (
        'gz-hot-16-merge-intervals', '合并重叠区间', 'medium', ['排序', '贪心'],
        '给定 n 个闭区间 [l_i, r_i]，合并所有重叠的区间并按左端点升序输出。',
        '第一行整数 n；接下来 n 行每行两个整数 l、r。', '若干行，每行两个整数表示合并后的区间。', '1 ≤ n ≤ 10^5',
        'n=int(input()); ivs=sorted(tuple(map(int,input().split())) for _ in range(n))\nres=[]\nfor l,r in ivs:\n if not res or l>res[-1][1]: res.append([l,r])\n else: res[-1][1]=max(res[-1][1],r)\nfor l,r in res: print(l,r)\n',
        ['4\n1 3\n2 6\n8 10\n15 18\n'],
        ['2\n1 4\n4 5\n', '3\n5 10\n1 3\n2 6\n'],
    ),
    (
        'gz-hot-17-daily-temps', '每日温度等待天数', 'medium', ['单调栈', '栈'],
        '给定连续 n 天的气温，对于每一天，输出至少要等几天才会出现更高气温；若之后都不升高则输出 0。',
        '第一行整数 n；第二行 n 个整数。', '一行 n 个整数。', '1 ≤ n ≤ 10^5',
        'n=int(input()); t=list(map(int,input().split())); ans=[0]*n; st=[]\nfor i,v in enumerate(t):\n while st and t[st[-1]]<v:\n  j=st.pop(); ans[j]=i-j\n st.append(i)\nprint(*ans)\n',
        ['8\n73 74 75 71 69 72 76 73\n'],
        ['4\n30 40 50 60\n', '3\n90 80 70\n'],
    ),
    (
        'gz-hot-18-sliding-window-max', '滑动窗口最大值', 'hard', ['单调队列', '滑动窗口', '队列'],
        '给定长度为 n 的整数数组和窗口大小 k，窗口每次向右移动一位，依次输出每个窗口内的最大值。',
        '第一行两个整数 n、k；第二行 n 个整数。', '一行 n-k+1 个整数。', '1 ≤ k ≤ n ≤ 10^5',
        'from collections import deque\nn,k=map(int,input().split()); a=list(map(int,input().split()))\ndq=deque(); ans=[]\nfor i,v in enumerate(a):\n while dq and a[dq[-1]]<=v: dq.pop()\n dq.append(i)\n if dq[0]<=i-k: dq.popleft()\n if i>=k-1: ans.append(a[dq[0]])\nprint(*ans)\n',
        ['8 3\n1 3 -1 -3 5 3 6 7\n'],
        ['1 1\n9\n', '5 2\n5 4 3 2 1\n'],
    ),
    (
        'gz-hot-19-kth-largest', '数组中的第 K 大元素', 'medium', ['堆', '排序', '分治'],
        '给定长度为 n 的整数数组和正整数 k，输出数组排序后的第 k 大元素（不去重）。',
        '第一行两个整数 n、k；第二行 n 个整数。', '一行一个整数。', '1 ≤ k ≤ n ≤ 10^5',
        'n,k=map(int,input().split()); a=sorted(map(int,input().split()),reverse=True)\nprint(a[k-1])\n',
        ['6 2\n3 2 1 5 6 4\n'],
        ['9 4\n3 2 3 1 2 4 5 5 6\n', '1 1\n-10\n'],
    ),
    (
        'gz-hot-20-top-k-freq', '前 K 个高频元素', 'medium', ['哈希', '堆', '排序'],
        '给定长度为 n 的整数数组和正整数 k，输出出现频率最高的 k 个不同整数；按频次降序排列，频次相同时按数值升序排列。',
        '第一行两个整数 n、k；第二行 n 个整数。', '一行 k 个整数。', '1 ≤ k ≤ 不同元素数 ≤ n ≤ 10^5',
        'from collections import Counter\nn,k=map(int,input().split()); c=Counter(map(int,input().split()))\nres=sorted(c.keys(),key=lambda x:(-c[x],x))[:k]\nprint(*res)\n',
        ['6 2\n1 1 1 2 2 3\n'],
        ['5 2\n4 4 2 2 1\n', '1 1\n7\n'],
    ),
    (
        'gz-hot-21-lru-cache', 'LRU 缓存机制模拟', 'medium', ['哈希', '链表', '数据结构'],
        '实现容量为 cap 的 LRU 缓存，支持 q 次操作：`PUT k v` 插入或更新键值；`GET k` 输出对应值（不存在输出 -1）。每次访问或更新都将该键置为最近使用，超容时淘汰最久未使用键。',
        '第一行两个整数 cap、q；接下来 q 行每行为 PUT k v 或 GET k。', '对每个 GET 输出一行结果。', '1 ≤ cap ≤ 10^4，1 ≤ q ≤ 10^5',
        'from collections import OrderedDict\nimport sys\nit=iter(sys.stdin.read().split()); cap=int(next(it)); q=int(next(it))\nod=OrderedDict(); out=[]\nfor _ in range(q):\n op=next(it)\n if op=="PUT":\n  k,v=int(next(it)),int(next(it))\n  od[k]=v; od.move_to_end(k)\n  if len(od)>cap: od.popitem(last=False)\n else:\n  k=int(next(it))\n  if k in od: od.move_to_end(k); out.append(str(od[k]))\n  else: out.append("-1")\nprint("\\n".join(out))\n',
        ['2 9\nPUT 1 1\nPUT 2 2\nGET 1\nPUT 3 3\nGET 2\nPUT 4 4\nGET 1\nGET 3\nGET 4\n'],
        ['1 4\nPUT 1 10\nPUT 2 20\nGET 1\nGET 2\n', '2 5\nPUT 1 1\nPUT 1 9\nGET 1\nPUT 2 2\nGET 2\n'],
    ),
    (
        'gz-hot-22-rotated-search', '旋转有序数组查找', 'medium', ['二分查找'],
        '原本严格递增的数组在未知下标处旋转了一次，给定该数组及目标值 target，输出 target 的 0-based 下标；不存在输出 -1。',
        '第一行两个整数 n、target；第二行 n 个互不相同的整数。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'n,t=map(int,input().split()); a=list(map(int,input().split()))\nl,r,ans=0,n-1,-1\nwhile l<=r:\n m=(l+r)//2\n if a[m]==t: ans=m; break\n if a[l]<=a[m]:\n  if a[l]<=t<a[m]: r=m-1\n  else: l=m+1\n else:\n  if a[m]<t<=a[r]: l=m+1\n  else: r=m-1\nprint(ans)\n',
        ['7 0\n4 5 6 7 0 1 2\n', '7 3\n4 5 6 7 0 1 2\n'],
        ['1 5\n5\n', '2 1\n3 1\n', '5 4\n3 4 5 1 2\n'],
    ),
    (
        'gz-hot-23-num-islands', '二维网格岛屿数量', 'medium', ['图论', 'BFS', 'DFS'],
        '给定 n 行 m 列的 0/1 网格（1 表示陆地，0 表示水域），上下左右相邻的陆地连成一座岛屿，求岛屿总数。',
        '第一行两个整数 n、m；接下来 n 行每行长度为 m 的 01 字符串。', '一行一个整数。', '1 ≤ n, m ≤ 300',
        'from collections import deque\nn,m=map(int,input().split()); g=[list(input().strip()) for _ in range(n)]; ans=0\nfor i in range(n):\n for j in range(m):\n  if g[i][j]=="1":\n   ans+=1; g[i][j]="0"; dq=deque([(i,j)])\n   while dq:\n    x,y=dq.popleft()\n    for dx,dy in ((1,0),(-1,0),(0,1),(0,-1)):\n     nx,ny=x+dx,y+dy\n     if 0<=nx<n and 0<=ny<m and g[nx][ny]=="1": g[nx][ny]="0"; dq.append((nx,ny))\nprint(ans)\n',
        ['4 5\n11000\n11000\n00100\n00011\n'],
        ['2 2\n00\n00\n', '3 3\n111\n010\n111\n'],
    ),
    (
        'gz-hot-24-course-schedule', '课程表拓扑可行性判定', 'medium', ['图论', '拓扑排序', 'BFS'],
        '共有 n 门课程（编号 0..n-1）及 m 条先修关系 (a, b) 表示学 a 前必须先学 b。判断是否能修完所有课程，能输出 YES，否则输出 NO。',
        '第一行两个整数 n、m；接下来 m 行每行两个整数 a、b。', 'YES 或 NO。', '1 ≤ n ≤ 10^5，0 ≤ m ≤ 2×10^5',
        'from collections import deque\nn,m=map(int,input().split()); adj=[[] for _ in range(n)]; ind=[0]*n\nfor _ in range(m):\n a,b=map(int,input().split()); adj[b].append(a); ind[a]+=1\ndq=deque(i for i in range(n) if ind[i]==0); seen=0\nwhile dq:\n u=dq.popleft(); seen+=1\n for v in adj[u]:\n  ind[v]-=1\n  if ind[v]==0: dq.append(v)\nprint("YES" if seen==n else "NO")\n',
        ['2 1\n1 0\n', '2 2\n1 0\n0 1\n'],
        ['4 3\n1 0\n2 1\n3 2\n', '3 3\n0 1\n1 2\n2 0\n'],
    ),
    (
        'gz-hot-25-dijkstra', '有向正权图单源最短路', 'medium', ['图论', '最短路', '堆'],
        '给定 n 个顶点（1..n）、m 条有向正权边 (u, v, w) 与起点 s，求 s 到每个顶点的最短距离；不可达输出 -1。',
        '第一行三个整数 n、m、s；接下来 m 行每行 u、v、w。', '一行 n 个整数。', '1 ≤ n ≤ 10^5，0 ≤ m ≤ 2×10^5，1 ≤ w ≤ 10^9',
        'import heapq,sys\nit=iter(sys.stdin.read().split()); n,m,s=int(next(it)),int(next(it)),int(next(it))\nadj=[[] for _ in range(n+1)]\nfor _ in range(m):\n u,v,w=int(next(it)),int(next(it)),int(next(it)); adj[u].append((v,w))\nINF=10**18; dist=[INF]*(n+1); dist[s]=0; h=[(0,s)]\nwhile h:\n d,u=heapq.heappop(h)\n if d!=dist[u]: continue\n for v,w in adj[u]:\n  if d+w<dist[v]: dist[v]=d+w; heapq.heappush(h,(d+w,v))\nprint(*(-1 if dist[i]>=INF else dist[i] for i in range(1,n+1)))\n',
        ['4 4 1\n1 2 2\n1 3 5\n2 3 1\n3 4 3\n'],
        ['3 1 1\n1 2 7\n', '3 3 2\n2 1 4\n1 3 2\n2 3 9\n'],
    ),
    (
        'gz-hot-26-tree-level-order', '二叉树层序遍历', 'easy', ['树', 'BFS', '队列'],
        '给定 n 个节点的二叉树（1..n，根为 1），每行给出节点 i 的权值、左子、右子（0 表示空），按层序输出每层节点权值。',
        '第一行整数 n；接下来 n 行每行 val、l、r。', '每层一行，输出该层节点权值，空格分隔。', '1 ≤ n ≤ 10^5',
        'from collections import deque\nn=int(input()); val=[0]*(n+1); lc=[0]*(n+1); rc=[0]*(n+1)\nfor i in range(1,n+1): val[i],lc[i],rc[i]=map(int,input().split())\ndq=deque([1])\nwhile dq:\n row=[]\n for _ in range(len(dq)):\n  u=dq.popleft(); row.append(str(val[u]))\n  if lc[u]: dq.append(lc[u])\n  if rc[u]: dq.append(rc[u])\n print(" ".join(row))\n',
        ['3\n10 2 3\n20 0 0\n30 0 0\n'],
        ['4\n1 2 0\n2 3 4\n3 0 0\n4 0 0\n', '1\n99 0 0\n'],
    ),
    (
        'gz-hot-27-tree-diameter', '树的直径长度', 'medium', ['树', 'DFS', 'BFS'],
        '给定一棵包含 n 个节点（1..n）的无权无向树，求树上任意两点间最长简单路径包含的边数（即树的直径）。',
        '第一行整数 n；接下来 n-1 行每行两个整数 u、v。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'from collections import deque\nn=int(input()); adj=[[] for _ in range(n+1)]\nfor _ in range(n-1):\n u,v=map(int,input().split()); adj[u].append(v); adj[v].append(u)\ndef bfs(s):\n d=[-1]*(n+1); d[s]=0; dq=deque([s]); far=s\n while dq:\n  u=dq.popleft()\n  if d[u]>d[far]: far=u\n  for v in adj[u]:\n   if d[v]==-1: d[v]=d[u]+1; dq.append(v)\n return far,d[far]\nu,_=bfs(1); _,ans=bfs(u); print(ans)\n',
        ['5\n1 2\n1 3\n2 4\n2 5\n'],
        ['1\n', '4\n1 2\n2 3\n3 4\n'],
    ),
    (
        'gz-hot-28-lca-tree', '有根树最近公共祖先', 'medium', ['树', 'DFS', '倍增'],
        '给定一棵以 1 为根、含 n 个节点的树及 q 次查询 (u, v)，输出 u 与 v 的最近公共祖先节点编号。',
        '第一行 n、q；接下来 n-1 行每行一条无向边；最后 q 行每行 u、v。', '共 q 行，每行一个整数。', '1 ≤ n, q ≤ 5×10^4',
        'import sys\nsys.setrecursionlimit(200000)\nit=iter(sys.stdin.read().split()); n,q=int(next(it)),int(next(it))\nadj=[[] for _ in range(n+1)]\nfor _ in range(n-1):\n u,v=int(next(it)),int(next(it)); adj[u].append(v); adj[v].append(u)\nLOG=17; up=[[0]*(n+1) for _ in range(LOG)]; dep=[0]*(n+1)\nst=[(1,0)]; order=[]\nwhile st:\n u,p=st.pop(); up[0][u]=p; order.append(u)\n for v in adj[u]:\n  if v!=p: dep[v]=dep[u]+1; st.append((v,u))\nfor k in range(1,LOG):\n for u in range(1,n+1): up[k][u]=up[k-1][up[k-1][u]]\nout=[]\nfor _ in range(q):\n u,v=int(next(it)),int(next(it))\n if dep[u]<dep[v]: u,v=v,u\n diff=dep[u]-dep[v]\n for k in range(LOG):\n  if diff>>k&1: u=up[k][u]\n if u==v: out.append(str(u)); continue\n for k in range(LOG-1,-1,-1):\n  if up[k][u]!=up[k][v]: u,v=up[k][u],up[k][v]\n out.append(str(up[0][u]))\nprint("\\n".join(out))\n',
        ['5 2\n1 2\n1 3\n2 4\n2 5\n4 5\n4 3\n'],
        ['4 2\n1 2\n2 3\n3 4\n3 4\n2 4\n'],
    ),
    (
        'gz-hot-29-n-queens', 'N 皇后合法方案数', 'hard', ['回溯', '递归', '位运算'],
        '在 n × n 的棋盘上放置 n 个皇后，使其互不攻击（同行、同列、同对角线不能有两个皇后），求合法摆放方案总数。',
        '一行一个正整数 n。', '一行一个整数。', '1 ≤ n ≤ 12',
        'n=int(input()); full=(1<<n)-1; ans=0\ndef dfs(c,d1,d2):\n global ans\n if c==full: ans+=1; return\n avail=full&~(c|d1|d2)\n while avail:\n  b=avail&-avail; avail-=b\n  dfs(c|b,(d1|b)<<1,(d2|b)>>1)\ndfs(0,0,0); print(ans)\n',
        ['4\n', '1\n'],
        ['2\n', '8\n', '10\n'],
    ),
    (
        'gz-hot-30-subsets-sum', '子集和计数（折半/背包）', 'medium', ['动态规划', '组合数学'],
        '给定 n 个正整数和目标和 S，求有多少个子集的元素之和恰好等于 S，结果对 10^9+7 取模。',
        '第一行两个整数 n、S；第二行 n 个正整数。', '一行一个整数。', '1 ≤ n ≤ 100，0 ≤ S ≤ 10^4',
        'n,S=map(int,input().split()); M=10**9+7; dp=[0]*(S+1); dp[0]=1\nfor x in map(int,input().split()):\n for v in range(S,x-1,-1): dp[v]=(dp[v]+dp[v-x])%M\nprint(dp[S])\n',
        ['4 5\n1 2 3 4\n'],
        ['3 0\n1 2 3\n', '5 5\n1 1 1 1 1\n', '4 10\n2 3 5 7\n'],
    ),
    (
        'gz-hot-31-min-path-sum', '网格最小路径和', 'medium', ['动态规划', '二维数组'],
        '给定 n × m 的非负整数网格，从左上角走到右下角，每次只能向右或向下移动一格，求路径上数字总和的最小值。',
        '第一行 n、m；接下来 n 行每行 m 个非负整数。', '一行一个整数。', '1 ≤ n, m ≤ 300',
        'n,m=map(int,input().split()); g=[list(map(int,input().split())) for _ in range(n)]\ndp=[10**18]*m; dp[0]=0\nfor i in range(n):\n dp[0]+=g[i][0]\n for j in range(1,m): dp[j]=min(dp[j],dp[j-1])+g[i][j]\nprint(dp[-1])\n',
        ['3 3\n1 3 1\n1 5 1\n4 2 1\n'],
        ['2 3\n1 2 3\n4 5 6\n', '1 1\n7\n'],
    ),
    (
        'gz-hot-32-jump-game', '跳跃游戏最少步数', 'medium', ['贪心', '数组'],
        '给定长度为 n 的非负整数数组 a，初始位于下标 0，在下标 i 最多可向右跳 a[i] 步。保证能到达末尾下标 n-1，求最少跳跃次数。',
        '第一行整数 n；第二行 n 个非负整数。', '一行一个整数。', '1 ≤ n ≤ 10^5',
        'n=int(input()); a=list(map(int,input().split()))\nsteps=end=far=0\nfor i in range(n-1):\n far=max(far,i+a[i])\n if i==end: steps+=1; end=far\nprint(steps)\n',
        ['5\n2 3 1 1 4\n'],
        ['1\n0\n', '5\n2 3 0 1 4\n', '6\n1 1 1 1 1 1\n'],
    ),
]


def run_ref(code: str, stdin: str) -> str:
    proc = subprocess.run([sys.executable, '-c', code], input=stdin, text=True, capture_output=True, timeout=5, check=True)
    return proc.stdout


def main():
    problems = []
    for slug, title, diff, tags, stmt, inp, out, cons, ref, pub_ins, priv_ins in SPECS:
        pub = [[s, run_ref(ref, s)] for s in pub_ins]
        priv = [[s, run_ref(ref, s)] for s in priv_ins]
        problems.append({
            'slug': slug,
            'title': title,
            'difficulty': diff,
            'tags': tags,
            'statement': stmt,
            'input_description': inp,
            'output_description': out,
            'constraints': cons,
            'starter': 'import sys\n\ndef main():\n    # TODO: 编写解法\n    pass\n\nif __name__ == "__main__":\n    main()\n',
            'source': '广州理工 OJ 原创中文经典题包（对标高频算法考点）',
            'judge_mode': 'exact',
            'time_limit_ms': 1500,
            'memory_limit_mb': 128,
            'fail_fast': False,
            'public_cases': pub,
            'private_cases': priv,
        })
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUT_PATH.write_text(json.dumps({'problems': problems}, ensure_ascii=False, indent=2), encoding='utf-8')
    print(f'Generated & verified {len(problems)} original Chinese problems -> {OUT_PATH}')


if __name__ == '__main__':
    main()
